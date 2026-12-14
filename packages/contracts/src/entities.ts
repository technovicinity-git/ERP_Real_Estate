// Generic entity API contracts (docs/07 §4.3, P2-07). Records are metadata-shaped, so their
// fields are open (`Record<string, unknown>`); the shape of every field is the effective
// EntityDefinition (`GET /meta/entities/:key`). Money stays a string, dates `YYYY-MM-DD`.
import { z } from 'zod';

import { parseFilterParam } from './filter.js';
import { PAGE_SIZE_DEFAULT, PAGE_SIZE_MAX, SortParam } from './pagination.js';

/** `real_estate.unit`, `x.site_visit` (module.entity, snake_case). */
export const EntityKeyParam = z
  .string()
  .regex(/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/, 'Unknown entity');

/** List query: `?page&pageSize&filter=<json>&sort=-a,b&q=&includeDeleted=true`. */
export const EntityListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(PAGE_SIZE_MAX).default(PAGE_SIZE_DEFAULT),
  filter: z
    .string()
    .max(10_000)
    .transform((raw, ctx) => {
      try {
        return parseFilterParam(raw);
      } catch (error) {
        ctx.addIssue({
          code: 'custom',
          message: error instanceof Error ? error.message : 'Invalid filter',
        });
        return z.NEVER;
      }
    })
    .optional(),
  sort: SortParam.optional(),
  q: z.string().trim().max(200).optional(),
  includeDeleted: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});
export type EntityListQuery = z.infer<typeof EntityListQuerySchema>;

export const EntityRecordSchema = z
  .object({ id: z.uuid(), version: z.number().int().min(1) })
  .catchall(z.unknown());
export type EntityRecord = z.infer<typeof EntityRecordSchema>;

/** `{ project_id: { <id>: 'Green View' } }` — display titles of looked-up records. */
export const LookupTitlesSchema = z.record(z.string(), z.record(z.string(), z.string()));

export const EntityListResponseSchema = z.object({
  data: z.array(EntityRecordSchema),
  meta: z.object({
    page: z.number().int(),
    pageSize: z.number().int(),
    total: z.number().int(),
    /** `total` is a lower bound: counting stopped there (large tables, P9-09). */
    totalCapped: z.boolean().optional(),
  }),
  titles: LookupTitlesSchema,
});
export type EntityListResponse = z.infer<typeof EntityListResponseSchema>;

export const EntityResponseSchema = z.object({
  data: EntityRecordSchema,
  titles: LookupTitlesSchema.default({}),
});
export type EntityResponse = z.infer<typeof EntityResponseSchema>;

/** Create: field values (child tables as arrays of rows). */
export const EntityCreateRequestSchema = z.record(z.string(), z.unknown());
/** Update: `version` + the changed fields. */
export const EntityUpdateRequestSchema = z
  .object({ version: z.number().int().min(1) })
  .catchall(z.unknown());
export const EntityVersionQuerySchema = z.object({ version: z.coerce.number().int().min(1) });

export const LookupQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export const LookupItemSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  subtitle: z.string().nullable(),
});
export const LookupResponseSchema = z.object({ data: z.array(LookupItemSchema) });
export type LookupItem = z.infer<typeof LookupItemSchema>;

export const RecordHistoryEntrySchema = z.object({
  id: z.string(),
  at: z.string(),
  userId: z.uuid().nullable(),
  userName: z.string().nullable().optional(),
  action: z.string(),
  diff: z.record(z.string(), z.object({ from: z.unknown(), to: z.unknown() })).nullable(),
});
export const RecordHistoryResponseSchema = z.object({ data: z.array(RecordHistoryEntrySchema) });
export type RecordHistoryEntry = z.infer<typeof RecordHistoryEntrySchema>;

export const CommentSchema = z.object({
  id: z.uuid(),
  body: z.string(),
  createdAt: z.string(),
  createdBy: z.uuid().nullable(),
  authorName: z.string().nullable(),
  version: z.number().int(),
  mine: z.boolean(),
});
export type Comment = z.infer<typeof CommentSchema>;
export const CommentListResponseSchema = z.object({ data: z.array(CommentSchema) });
export const CreateCommentRequestSchema = z.object({ body: z.string().trim().min(1).max(5000) });

// ------------------------------------------------------------------ import (P2-17)

/** The uploaded file (POST /files) to read. */
export const EntityImportPreviewRequestSchema = z.object({ fileId: z.uuid() });
export const EntityImportFieldSchema = z.object({
  key: z.string(),
  label: z.object({ en: z.string(), bn: z.string().optional() }),
  type: z.string(),
  required: z.boolean(),
});
export const EntityImportPreviewResponseSchema = z.object({
  headers: z.array(z.string()),
  /** The first rows, as text. */
  sample: z.array(z.array(z.string())),
  totalRows: z.number().int(),
  /** Header → field key or null (by key/label, case and spacing ignored). */
  suggested: z.record(z.string(), z.string().nullable()),
  fields: z.array(EntityImportFieldSchema),
});
export type EntityImportPreviewResponse = z.infer<typeof EntityImportPreviewResponseSchema>;
export type EntityImportField = z.infer<typeof EntityImportFieldSchema>;

export const EntityImportRequestSchema = z.object({
  fileId: z.uuid(),
  /** Header → field key; unmapped headers are skipped. */
  mapping: z.record(z.string(), z.string().regex(/^[a-z][a-z0-9_]*$/)),
});
export type EntityImportRequest = z.infer<typeof EntityImportRequestSchema>;
export const EntityImportResponseSchema = z.object({ jobId: z.uuid() });
/** `job.result` of a finished import. */
export const EntityImportResultSchema = z.object({
  total: z.number().int(),
  imported: z.number().int(),
  failed: z.number().int(),
});
export type EntityImportResult = z.infer<typeof EntityImportResultSchema>;
