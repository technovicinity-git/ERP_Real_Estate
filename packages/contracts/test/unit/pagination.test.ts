import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  cursorPaginated,
  CursorQuery,
  PAGE_SIZE_MAX,
  PageQuery,
  paginated,
  SORT_MAX_FIELDS,
  SortParam,
} from '../../src/pagination.js';

describe('PageQuery', () => {
  it('defaults to page 1, pageSize 50', () => {
    expect(PageQuery.parse({})).toEqual({ page: 1, pageSize: 50 });
  });

  it('coerces query-string values', () => {
    expect(PageQuery.parse({ page: '3', pageSize: '25' })).toEqual({ page: 3, pageSize: 25 });
  });

  it(`accepts pageSize ${PAGE_SIZE_MAX} and rejects ${PAGE_SIZE_MAX + 1}`, () => {
    expect(PageQuery.safeParse({ pageSize: String(PAGE_SIZE_MAX) }).success).toBe(true);
    expect(PageQuery.safeParse({ pageSize: String(PAGE_SIZE_MAX + 1) }).success).toBe(false);
  });

  it.each([{ page: '0' }, { page: '-1' }, { page: '1.5' }, { page: 'abc' }, { pageSize: '0' }])(
    'rejects %j',
    (query) => {
      expect(PageQuery.safeParse(query).success).toBe(false);
    },
  );
});

describe('CursorQuery', () => {
  it('cursor is optional, limit defaults to 50', () => {
    expect(CursorQuery.parse({})).toEqual({ limit: 50 });
    expect(CursorQuery.parse({ cursor: 'abc', limit: '10' })).toEqual({ cursor: 'abc', limit: 10 });
    expect(CursorQuery.safeParse({ cursor: '' }).success).toBe(false);
  });
});

describe('response envelopes', () => {
  const Unit = z.object({ id: z.string(), code: z.string() });

  it('paginated wraps items with page meta', () => {
    const Page = paginated(Unit);
    const body = { data: [{ id: '1', code: 'A-5' }], meta: { page: 1, pageSize: 50, total: 1 } };
    expect(Page.parse(body)).toEqual(body);
    expect(Page.safeParse({ ...body, meta: { page: 1, pageSize: 50, total: -1 } }).success).toBe(
      false,
    );
  });

  it('cursorPaginated has a nullable nextCursor', () => {
    const Page = cursorPaginated(Unit);
    expect(Page.safeParse({ data: [], meta: { nextCursor: null } }).success).toBe(true);
    expect(Page.safeParse({ data: [], meta: { nextCursor: 'x' } }).success).toBe(true);
    expect(Page.safeParse({ data: [], meta: {} }).success).toBe(false);
  });
});

describe('SortParam', () => {
  it('parses the 07 §1 example', () => {
    expect(SortParam.parse('-created_at,doc_no')).toEqual([
      { field: 'created_at', dir: 'desc' },
      { field: 'doc_no', dir: 'asc' },
    ]);
  });

  it('allows relation paths and surrounding spaces', () => {
    expect(SortParam.parse(' customer.name , -cf.facing ')).toEqual([
      { field: 'customer.name', dir: 'asc' },
      { field: 'cf.facing', dir: 'desc' },
    ]);
  });

  it('empty means no sort', () => {
    expect(SortParam.parse('')).toEqual([]);
  });

  it.each(['created_at;drop', '--created_at', '+doc_no', 'a,,b', 'Doc_No', 'a.b.c'])(
    'rejects %j',
    (raw) => {
      expect(SortParam.safeParse(raw).success).toBe(false);
    },
  );

  it('rejects duplicate fields', () => {
    expect(SortParam.safeParse('doc_no,-doc_no').success).toBe(false);
  });

  it(`allows at most ${SORT_MAX_FIELDS} fields`, () => {
    const fields = (n: number) => Array.from({ length: n }, (_, i) => `f${i}`).join(',');
    expect(SortParam.safeParse(fields(SORT_MAX_FIELDS)).success).toBe(true);
    expect(SortParam.safeParse(fields(SORT_MAX_FIELDS + 1)).success).toBe(false);
  });
});
