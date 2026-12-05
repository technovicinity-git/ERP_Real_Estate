// Import jobs (07 §4.3 `POST /e/:entity/import`, P2-17). The worker reads the uploaded CSV/XLSX,
// maps columns to fields, checks every row with the same rules as the API (types, options,
// required/conditional, custom validation — @nexus/core-metadata), resolves lookups by the
// target's title/search fields or id, and inserts valid rows through the repository (audited,
// company of the requester, `created_by` = the requester), 500 rows per transaction, each row
// in its own savepoint (a duplicate fails that row only). Rejected rows go to an error workbook
// (the original cells + the reason) the user downloads and fixes.
import { Readable } from 'node:stream';

import { defineEvent, publish } from '@nexus/core-events';
import { type StorageDriver, storageKey } from '@nexus/core-files';
import {
  type EntityDefinition,
  type FieldDefinition,
  FieldProblems,
  formulaValue,
  normalizeFieldValue,
  type RuleContext,
  validateRecord,
  withFormulas,
} from '@nexus/core-metadata';
import { asyncJobs, type Database, files, newId, type RepoContext, withTenant } from '@nexus/db';
import { eq } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import { z } from 'zod';

import { type EntityModel, EntityModels, flatValues, toStorage } from '../entity-model.js';
import { updateJob } from '../jobs.js';
import type { MetadataStore } from '../metadata-store.js';
import { recordChanged } from '../record-events.js';
import { MAX_IMPORT_ROWS, parseImportFile } from './parse.js';

export const importRequested = defineEvent('core.import.requested', z.object({ jobId: z.uuid() }));

export interface ImportJobInput {
  entity: string;
  fileId: string;
  /** Column header → field key (columns not mapped are ignored). */
  mapping: Record<string, string>;
  companyId: string | null;
  /** The requester's expression context at request time (user, company, settings, today). */
  context: RuleContext;
}

/** Issues document numbers (`@nexus/core-numbering` NumberingService.next). */
export type IssueNumber = (
  tx: Parameters<Parameters<Database['transaction']>[0]>[0],
  input: { companyId: string; docType: string },
) => Promise<{ number: string }>;

/** Fields a file can fill: stored, not computed, not child tables. */
export function importableFields(entity: EntityDefinition): FieldDefinition[] {
  return entity.fields.filter(
    (f) =>
      ![
        'table',
        'rollup',
        'formula',
        'file',
        'image',
        'files',
        'signature',
        'geo',
        'json',
      ].includes(f.type) && f.readOnly !== true,
  );
}

const norm = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, ' ');

/** Header → field by key or label (EN/BN), case and spacing ignored. */
export function suggestMapping(
  headers: string[],
  entity: EntityDefinition,
): Record<string, string | null> {
  const fields = importableFields(entity);
  return Object.fromEntries(
    headers.map((h) => {
      const n = norm(h);
      const f = fields.find(
        (x) =>
          norm(x.key) === n || norm(x.label.en) === n || (x.label.bn && norm(x.label.bn) === n),
      );
      return [h, f?.key ?? null];
    }),
  );
}

const TRUE = new Set(['true', 'yes', 'y', '1', 'হ্যাঁ']);
const FALSE = new Set(['false', 'no', 'n', '0', 'না']);

/** A cell's text → the value the field type expects (checked afterwards). */
function cellValue(f: FieldDefinition, raw: string): unknown {
  const v = raw.trim();
  if (f.type === 'boolean')
    return TRUE.has(v.toLowerCase()) ? true : FALSE.has(v.toLowerCase()) ? false : v;
  if (f.type === 'int') return /^-?\d+$/.test(v) ? Number(v) : v;
  if (f.type === 'multiselect')
    return v
      .split(/[,;]/)
      .map((x) => x.trim())
      .filter(Boolean);
  if (f.type === 'select') {
    const option = f.options?.find(
      (o) => o.value === v || norm(o.label.en) === norm(v) || (o.label.bn && o.label.bn === v),
    );
    return option?.value ?? v;
  }
  if (['decimal', 'money', 'percent'].includes(f.type)) return v.replace(/,/g, '');
  return v;
}

export interface ImportDeps {
  db: Database;
  metadata: MetadataStore;
  storage: StorageDriver;
  /** Reads a stored file's bytes. */
  loadFile: (
    tenantId: string,
    fileId: string,
  ) => Promise<{ bytes: Buffer; mime: string; name: string }>;
  /** Number series of entities with `numberSeries` (left empty → the import fails those rows). */
  issueNumber?: IssueNumber;
  now?: () => Date;
}

const CHUNK = 500;

export function importJobHandler(deps: ImportDeps) {
  const now = deps.now ?? (() => new Date());
  return async (payload: { jobId: string }, envelope: { tenantId: string }) => {
    const tenantId = envelope.tenantId;
    const job = await withTenant({ db: deps.db, tenantId }, async (tx) => {
      const [row] = await tx
        .select()
        .from(asyncJobs)
        .where(eq(asyncJobs.id, payload.jobId))
        .for('update');
      if (!row || row.status === 'done' || row.status === 'failed') return null;
      await updateJob(tx, row.id, { status: 'running', startedAt: now(), progress: 1 });
      return row;
    });
    if (!job) return;
    const input = job.input as ImportJobInput;
    try {
      const result = await runImport(deps, tenantId, job.id, job.requestedBy, input);
      await withTenant({ db: deps.db, tenantId }, (tx) =>
        updateJob(tx, job.id, {
          status: 'done',
          progress: 100,
          result: result.summary,
          resultFileId: result.errorFileId,
          finishedAt: now(),
        }),
      );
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

async function lookupIndex(
  deps: ImportDeps,
  tenantId: string,
  companyId: string | null,
  target: EntityModel,
) {
  const map = new Map<string, string>();
  await withTenant({ db: deps.db, tenantId }, async (tx) => {
    const repo: RepoContext = {
      tx,
      tenantId,
      companyId,
      companyIds: companyId ? [companyId] : [],
      userId: null,
    };
    for (let offset = 0; ; offset += 1000) {
      const { rows } = await target.repo.list(repo, { limit: 1000, offset, noTotal: true });
      for (const r of rows) {
        const values = flatValues(target, r);
        map.set(r.id.toLowerCase(), r.id);
        for (const k of [target.def.titleField, ...target.def.searchFields]) {
          const v = values[k];
          if (typeof v === 'string' && v) map.set(norm(v), r.id);
        }
      }
      if (rows.length < 1000) break;
    }
  });
  return map;
}

export async function runImport(
  deps: ImportDeps,
  tenantId: string,
  jobId: string,
  userId: string | null,
  input: ImportJobInput,
) {
  const loaded = await deps.metadata.get(tenantId);
  const models = new EntityModels(loaded.metadata, loaded.hash, deps.metadata.modules);
  const model = models.get(input.entity);
  const def = model.def;
  const file = await deps.loadFile(tenantId, input.fileId);
  const sheet = await parseImportFile(file.bytes, file.mime, file.name);
  if (sheet.rows.length > MAX_IMPORT_ROWS)
    throw new Error(`At most ${MAX_IMPORT_ROWS} rows per file`);
  const fields = new Map(importableFields(def).map((f) => [f.key, f]));
  const columns = sheet.headers
    .map((h, i) => ({ index: i, header: h, field: fields.get(input.mapping[h] ?? '') }))
    .filter((c): c is { index: number; header: string; field: FieldDefinition } =>
      Boolean(c.field),
    );
  const lookups = new Map<string, Map<string, string>>();
  for (const c of columns) {
    if (c.field.type === 'lookup' && c.field.lookup && !lookups.has(c.field.key)) {
      const target = models.find(c.field.lookup.entity);
      if (target)
        lookups.set(c.field.key, await lookupIndex(deps, tenantId, input.companyId, target));
    }
  }
  if (def.hooks.length)
    throw new Error('This entity runs server rules on save; it can’t be imported from a file');
  const ctx = input.context;
  const numberTarget = def.numberSeries
    ? (model.field('doc_no') ?? model.field(def.titleField))
    : undefined;
  const errors: { row: number; cells: string[]; error: string }[] = [];
  let imported = 0;

  for (let start = 0; start < sheet.rows.length; start += CHUNK) {
    const chunk = sheet.rows.slice(start, start + CHUNK);
    await withTenant({ db: deps.db, tenantId }, async (tx) => {
      const repo: RepoContext = {
        tx,
        tenantId,
        companyId: input.companyId,
        companyIds: input.companyId ? [input.companyId] : [],
        userId,
      };
      for (const [offset, cells] of chunk.entries()) {
        const rowNumber = start + offset + 2; // 1-based, after the header row
        const problems = new FieldProblems();
        let values: Record<string, unknown> = {};
        for (const c of columns) {
          const raw = cells[c.index] ?? '';
          if (!raw.trim()) continue;
          if (c.field.type === 'lookup') {
            const id =
              lookups.get(c.field.key)?.get(norm(raw)) ??
              lookups.get(c.field.key)?.get(raw.trim().toLowerCase());
            if (!id) problems.add(c.field.key, 'not_found', `"${raw.trim()}" not found`);
            else values[c.field.key] = id;
            continue;
          }
          const v = normalizeFieldValue(c.field, cellValue(c.field, raw), c.field.key, problems);
          if (v !== undefined) values[c.field.key] = v;
        }
        for (const f of def.fields) {
          if (values[f.key] !== undefined || f.default === undefined || f.type === 'table')
            continue;
          const v =
            typeof f.default === 'object' && f.default !== null
              ? formulaValue({ ...f, formula: f.default as never }, values, ctx)
              : f.default;
          if (v !== undefined && v !== null)
            values[f.key] = normalizeFieldValue(f, v, f.key, problems) ?? null;
        }
        values = withFormulas(def, values, ctx);
        for (const d of validateRecord(def, values, ctx).details) {
          if (!problems.has(d.path)) problems.add(d.path, d.code, d.message);
        }
        if (problems.any) {
          errors.push({
            row: rowNumber,
            cells,
            error: problems.details
              .map(
                (d) =>
                  `${def.fields.find((f) => f.key === d.path)?.label.en ?? d.path}: ${d.message}`,
              )
              .join('; '),
          });
          continue;
        }
        try {
          await tx.transaction(async (inner) => {
            const rowRepo = { ...repo, tx: inner };
            if (
              numberTarget &&
              (values[numberTarget.key] === undefined ||
                values[numberTarget.key] === null ||
                values[numberTarget.key] === '')
            ) {
              if (!deps.issueNumber || !input.companyId)
                throw new Error('No number series for this document');
              values[numberTarget.key] = (
                await deps.issueNumber(inner, {
                  companyId: input.companyId,
                  docType: def.numberSeries!,
                })
              ).number;
            }
            const row = await model.repo.insert(rowRepo, toStorage(model, values));
            // Automations and other listeners see an import like any other create.
            await publish(
              rowRepo,
              recordChanged,
              {
                entity: model.key,
                id: row.id,
                action: 'create',
                changed: Object.keys(values),
                depth: 0,
                userId,
                companyId: input.companyId,
              },
              { aggregate: model.key, aggregateId: row.id },
            );
          });
          imported += 1;
        } catch (error) {
          const code = (error as { code?: string }).code;
          errors.push({
            row: rowNumber,
            cells,
            error:
              code === 'DUPLICATE'
                ? 'Another record already has this value'
                : error instanceof Error
                  ? error.message
                  : String(error),
          });
        }
      }
      await updateJob(tx, jobId, {
        progress: Math.min(
          99,
          Math.round(((start + chunk.length) / Math.max(1, sheet.rows.length)) * 100),
        ),
      });
    });
  }

  let errorFileId: string | null = null;
  if (errors.length) {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Errors');
    ws.addRow(['Row', ...sheet.headers, 'Error']);
    ws.getRow(1).font = { bold: true };
    for (const e of errors)
      ws.addRow([e.row, ...sheet.headers.map((_, i) => e.cells[i] ?? ''), e.error]);
    const body = Buffer.from(await wb.xlsx.writeBuffer());
    errorFileId = newId();
    const at = new Date();
    const key = storageKey(tenantId, errorFileId, at);
    const stored = await deps.storage.put(key, Readable.from([body]), 50 * 1024 * 1024);
    await withTenant({ db: deps.db, tenantId }, (tx) =>
      tx.insert(files).values({
        id: errorFileId!,
        tenantId,
        storage: deps.storage.kind,
        storageKey: key,
        originalName: `${input.entity.replace('.', '-')}-import-errors.xlsx`,
        mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        size: stored.size,
        sha256: stored.sha256,
        scanStatus: 'clean',
        uploadedBy: userId,
        createdAt: at,
      }),
    );
  }
  return { summary: { total: sheet.rows.length, imported, failed: errors.length }, errorFileId };
}

/** Reads an uploaded file for an import (row from `files` + bytes from storage). */
export function importFileLoader(db: Database, storage: StorageDriver) {
  return async (tenantId: string, fileId: string) => {
    const [row] = await withTenant({ db, tenantId }, (tx) =>
      tx.select().from(files).where(eq(files.id, fileId)),
    );
    if (!row || row.deletedAt) throw new Error('The uploaded file is gone');
    const chunks: Buffer[] = [];
    for await (const c of await storage.get(row.storageKey))
      chunks.push(Buffer.from(c as Uint8Array));
    return { bytes: Buffer.concat(chunks), mime: row.mime, name: row.originalName };
  };
}
