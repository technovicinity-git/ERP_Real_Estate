// P1-06 audit viewer contracts: query parsing (repeated or comma-separated actions, window,
// limit) and the response shape.
import { describe, expect, it } from 'vitest';

import {
  AUDIT_ACTION_VALUES,
  AuditLogQuerySchema,
  AuditLogResponseSchema,
} from '../../src/admin.js';

describe('AuditLogQuerySchema', () => {
  it('defaults the limit and accepts actions repeated or comma-separated', () => {
    expect(AuditLogQuerySchema.parse({})).toEqual({ limit: 50 });
    expect(AuditLogQuerySchema.parse({ action: ['create', 'update'] }).action).toEqual([
      'create',
      'update',
    ]);
    expect(AuditLogQuerySchema.parse({ action: 'login,logout', limit: '10' })).toMatchObject({
      action: ['login', 'logout'],
      limit: 10,
    });
  });

  it.each([
    [{ action: 'hack' }],
    [{ limit: '0' }],
    [{ limit: '201' }],
    [{ from: '2026-11-30T00:00:00Z', to: '2026-11-01T00:00:00Z' }],
    [{ userId: 'nope' }],
    [{ entity: '' }],
  ])('refuses %j', (q) => {
    expect(AuditLogQuerySchema.safeParse(q).success).toBe(false);
  });

  it('keeps a valid window', () => {
    const q = AuditLogQuerySchema.parse({
      from: '2026-11-01T00:00:00Z',
      to: '2026-11-30T00:00:00Z',
    });
    expect(q).toMatchObject({ from: '2026-11-01T00:00:00Z', to: '2026-11-30T00:00:00Z' });
  });

  it('lists every audit action once', () => {
    expect(new Set(AUDIT_ACTION_VALUES).size).toBe(AUDIT_ACTION_VALUES.length);
    expect(AUDIT_ACTION_VALUES).toContain('view_as');
  });
});

describe('AuditLogResponseSchema', () => {
  it('parses a page', () => {
    const page = AuditLogResponseSchema.parse({
      data: [
        {
          id: 1,
          at: '2026-11-01T00:00:00.000Z',
          action: 'create',
          entity: 're.unit',
          recordId: 'u1',
          company: null,
          user: null,
          ip: null,
          userAgent: null,
          requestId: null,
          before: null,
          after: { a: 1 },
          diff: null,
        },
      ],
      meta: { nextCursor: null },
    });
    expect(page.data).toHaveLength(1);
  });
});
