// Import wizard API (docs/07 §4.3, P2-17). Who may import: holders of `<pk>.import` and of the
// entity's create key; only fields the user may edit can be mapped. The file is one the user
// uploaded (POST /files, CSV or XLSX). Preview reads the headers, a sample and suggests a
// mapping; the import itself is a worker job (`core.import.requested`) that checks every row
// with the API's rules and writes an error workbook for the rows it rejects.
import { AppError } from '@nexus/contracts';
import { fieldAccess, fieldLevel } from '@nexus/core-auth';
import { publish } from '@nexus/core-events';
import type { StorageDriver } from '@nexus/core-files';
import { type Database, files } from '@nexus/db';
import {
  createJob,
  importableFields,
  type ImportJobInput,
  importRequested,
  MAX_IMPORT_ROWS,
  type ParsedSheet,
  parseImportFile,
  suggestMapping,
} from '@nexus/engine';
import { and, eq, isNull } from 'drizzle-orm';
import type { Request } from 'express';

import type { EntityService } from '../entities/service.js';
import { inTransaction } from '../repo-context.js';

const IMPORT_TYPES = new Set([
  'text/csv',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);
const SAMPLE_ROWS = 5;

export class ImportService {
  constructor(
    private readonly entities: EntityService,
    private readonly storage: StorageDriver,
  ) {}

  /** The entity, the permission check and the fields this user may fill. */
  private async target(req: Request, entityKey: string) {
    if (req.ctx.viewAs) throw new AppError('FORBIDDEN', 'View-as sessions are read-only');
    const models = await this.entities.models(req.ctx.tenantId!);
    const model = models.get(entityKey);
    if (model.def.kind === 'child') throw new AppError('NOT_FOUND', `No entity "${entityKey}"`);
    if (models.isReadonly(model.key))
      throw new AppError(
        'LICENSE_READONLY',
        'This data is read-only: its feature is no longer licensed',
      );
    const has = async (keys: string[]) => {
      for (const k of keys) if (await req.ctx.can(k)) return true;
      return false;
    };
    if (
      !(await has(model.permissionKeys('import'))) ||
      !(await has(model.permissionKeys('create')))
    ) {
      throw new AppError('FORBIDDEN', 'You don’t have permission to import this');
    }
    if (model.def.hooks.length) {
      throw new AppError(
        'BUSINESS_RULE',
        'This entity runs server rules on save; it can’t be imported from a file',
        { rule: 'import_not_supported' },
      );
    }
    const access = await req.ctx.access();
    if (!access) throw new AppError('FORBIDDEN', 'You don’t have permission to import this');
    const fa = fieldAccess(access, model.def.permissionsKey);
    const fields = importableFields(model.def).filter((f) => fieldLevel(fa, f.key) === 'edit');
    return { model, fields };
  }

  private file(req: Request, fileId: string) {
    return readImportSheet(req, this.entities.db, this.storage, fileId);
  }

  async preview(req: Request, entityKey: string, fileId: string) {
    const { model, fields } = await this.target(req, entityKey);
    const sheet = await this.file(req, fileId);
    const allowed = new Set(fields.map((f) => f.key));
    const suggested = Object.fromEntries(
      Object.entries(suggestMapping(sheet.headers, model.def)).map(([h, k]) => [
        h,
        k && allowed.has(k) ? k : null,
      ]),
    );
    return {
      headers: sheet.headers,
      sample: sheet.rows.slice(0, SAMPLE_ROWS),
      totalRows: sheet.rows.length,
      suggested,
      fields: fields.map((f) => ({
        key: f.key,
        label: f.label,
        type: f.type,
        required: f.required === true,
      })),
    };
  }

  async start(
    req: Request,
    entityKey: string,
    body: { fileId: string; mapping: Record<string, string> },
  ) {
    const { model, fields } = await this.target(req, entityKey);
    const sheet = await this.file(req, body.fileId);
    const allowed = new Set(fields.map((f) => f.key));
    const headers = new Set(sheet.headers);
    const details: { path: string; code: string; message: string }[] = [];
    const used = new Set<string>();
    for (const [header, key] of Object.entries(body.mapping)) {
      if (!headers.has(header))
        details.push({
          path: `mapping.${header}`,
          code: 'unknown_column',
          message: `No column "${header}" in the file`,
        });
      else if (!allowed.has(key))
        details.push({
          path: `mapping.${header}`,
          code: 'unknown_field',
          message: `"${key}" can’t be imported`,
        });
      else if (used.has(key))
        details.push({
          path: `mapping.${header}`,
          code: 'duplicate',
          message: `Two columns map to "${key}"`,
        });
      used.add(key);
    }
    for (const f of fields) {
      if (
        f.required === true &&
        f.default === undefined &&
        !used.has(f.key) &&
        !(model.def.numberSeries && (f.key === 'doc_no' || f.key === model.def.titleField))
      ) {
        details.push({
          path: `mapping`,
          code: 'required',
          message: `Map a column to "${f.label.en}"`,
        });
      }
    }
    if (!used.size)
      details.push({ path: 'mapping', code: 'required', message: 'Map at least one column' });
    if (details.length)
      throw new AppError('VALIDATION_FAILED', 'Check the column mapping', { details });

    const context = await this.entities.exprBase(req);
    return inTransaction(
      req,
      this.entities.db,
      { permission: model.permissionKeys('import')[0]!, entity: model.def.permissionsKey },
      async (repo) => {
        const input: ImportJobInput = {
          entity: model.key,
          fileId: body.fileId,
          mapping: body.mapping,
          companyId: repo.companyId,
          context: context,
        };
        const jobId = await createJob(repo, 'import', input as unknown as Record<string, unknown>);
        await publish(
          repo,
          importRequested,
          { jobId },
          { aggregate: 'core.job', aggregateId: jobId },
        );
        return { jobId };
      },
    );
  }
}

/**
 * An uploaded file read as a sheet: the user's own, clean, CSV or XLSX, with a header row and
 * at most MAX_IMPORT_ROWS rows. Also the reader of modules' own imports (attendance, P7-03).
 */
export async function readImportSheet(
  req: Request,
  db: Database,
  storage: StorageDriver,
  fileId: string,
): Promise<ParsedSheet & { name: string }> {
  const row = await inTransaction(req, db, {}, async (repo) => {
    const [f] = await repo.tx
      .select()
      .from(files)
      .where(
        and(eq(files.id, fileId), eq(files.uploadedBy, repo.userId!), isNull(files.deletedAt)),
      );
    return f;
  });
  if (!row) throw new AppError('NOT_FOUND', 'File not found');
  if (row.scanStatus === 'infected')
    throw new AppError('VALIDATION_FAILED', 'This file failed the virus scan');
  if (!IMPORT_TYPES.has(row.mime)) {
    throw new AppError('VALIDATION_FAILED', 'Upload a CSV or Excel (.xlsx) file', {
      details: [
        {
          path: 'fileId',
          code: 'unsupported_type',
          message: 'Upload a CSV or Excel (.xlsx) file',
        },
      ],
    });
  }
  const chunks: Buffer[] = [];
  for await (const c of await storage.get(row.storageKey))
    chunks.push(Buffer.from(c as Uint8Array));
  try {
    const sheet = await parseImportFile(Buffer.concat(chunks), row.mime, row.originalName);
    if (!sheet.headers.length) throw new Error('The file has no header row');
    if (sheet.rows.length > MAX_IMPORT_ROWS)
      throw new Error(`At most ${MAX_IMPORT_ROWS.toLocaleString('en')} rows per file`);
    return { ...sheet, name: row.originalName };
  } catch (e) {
    const message = e instanceof Error ? e.message : 'The file can’t be read';
    throw new AppError('VALIDATION_FAILED', message, {
      details: [{ path: 'fileId', code: 'unreadable', message }],
    });
  }
}
