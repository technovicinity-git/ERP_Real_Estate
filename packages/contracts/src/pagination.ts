// List query contracts: pagination and sorting (docs/07-API-SPEC.md §1).
//   ?page=1&pageSize=50 → { data, meta: { page, pageSize, total } }
//   ?cursor=...&limit=50 → { data, meta: { nextCursor } }   (ledgers, audit log)
//   ?sort=-created_at,doc_no
import { z } from 'zod';

import { FIELD_PATH_PATTERN } from './filter.js';

export const PAGE_SIZE_DEFAULT = 50;
export const PAGE_SIZE_MAX = 200;
export const SORT_MAX_FIELDS = 5;

const pageSize = z.coerce.number().int().min(1).max(PAGE_SIZE_MAX).default(PAGE_SIZE_DEFAULT);

/** Query-string params, so numbers are coerced from strings. */
export const PageQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize,
});
export type PageQuery = z.infer<typeof PageQuery>;

export const PageMeta = z.object({
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1).max(PAGE_SIZE_MAX),
  total: z.number().int().min(0),
});
export type PageMeta = z.infer<typeof PageMeta>;

export const paginated = <T extends z.ZodType>(item: T) =>
  z.object({ data: z.array(item), meta: PageMeta });

export const CursorQuery = z.object({
  cursor: z.string().min(1).max(500).optional(),
  limit: pageSize,
});
export type CursorQuery = z.infer<typeof CursorQuery>;

export const cursorPaginated = <T extends z.ZodType>(item: T) =>
  z.object({ data: z.array(item), meta: z.object({ nextCursor: z.string().nullable() }) });

export type SortSpec = { field: string; dir: 'asc' | 'desc' };

/** `?sort=-created_at,doc_no` → `[{ field: 'created_at', dir: 'desc' }, { field: 'doc_no', dir: 'asc' }]`. */
export const SortParam = z
  .string()
  .max(500)
  .transform((raw, ctx): SortSpec[] => {
    if (raw.trim() === '') return [];
    const specs: SortSpec[] = [];
    for (const part of raw.split(',').map((p) => p.trim())) {
      const desc = part.startsWith('-');
      const field = desc ? part.slice(1) : part;
      if (!FIELD_PATH_PATTERN.test(field)) {
        ctx.addIssue({ code: 'custom', message: `"${part}" is not a valid sort field` });
        return z.NEVER;
      }
      if (specs.some((s) => s.field === field)) {
        ctx.addIssue({ code: 'custom', message: `"${field}" is sorted more than once` });
        return z.NEVER;
      }
      specs.push({ field, dir: desc ? 'desc' : 'asc' });
    }
    if (specs.length > SORT_MAX_FIELDS) {
      ctx.addIssue({ code: 'custom', message: `At most ${SORT_MAX_FIELDS} sort fields` });
      return z.NEVER;
    }
    return specs;
  });
