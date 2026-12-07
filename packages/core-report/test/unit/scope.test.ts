// View row scope (P5-16): a report view applies the scope kinds it has columns for; the others
// match nothing (fail closed), never everything.
import { sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import { compileReport, usableScope } from '../../src/compile.js';

const P1 = '00000000-0000-4000-8000-000000000001';
const U1 = '00000000-0000-4000-8000-0000000000a1';

describe('usableScope', () => {
  const columns = { company: sql`c`, project: sql`p` };

  it('keeps all/none as they are', () => {
    expect(usableScope({ kind: 'all' }, columns)).toEqual({ kind: 'all' });
    expect(usableScope({ kind: 'none' }, columns)).toEqual({ kind: 'none' });
  });

  it('drops the terms the view has no column for', () => {
    expect(
      usableScope(
        {
          kind: 'any',
          terms: [
            { kind: 'own', userId: U1 },
            { kind: 'project', projectIds: [P1] },
          ],
        },
        columns,
      ),
    ).toEqual({ kind: 'any', terms: [{ kind: 'project', projectIds: [P1] }] });
    expect(usableScope({ kind: 'any', terms: [{ kind: 'own', userId: U1 }] }, columns)).toEqual({
      kind: 'none',
    });
  });
});

describe('compileReport on a scoped view', () => {
  const def = {
    key: 're.units',
    label: { en: 'Units' },
    category: 'real_estate',
    source: {
      sqlView: 'rpt_re_units',
      scope: { permission: 're.unit.read', project: 'project_id' },
    },
    columns: [{ key: 'unit_code', expr: 'unit_code', label: { en: 'Unit' } }],
    filters: [],
    params: [],
    groupBy: [],
    orderBy: [],
  };
  const ctx = {
    entity: () => undefined,
    tenantId: P1,
    companyIds: [P1],
    params: {},
    today: '2026-12-07',
    limit: 10,
  };
  const text = (scope?: Parameters<typeof usableScope>[0]) =>
    new PgDialect().sqlToQuery(compileReport(def, { ...ctx, ...(scope ? { scope } : {}) }).sql).sql;

  it('filters the project column for project-scoped users', () => {
    expect(text({ kind: 'any', terms: [{ kind: 'project', projectIds: [P1] }] })).toContain(
      '"v"."project_id" = any(',
    );
  });

  it('matches nothing for a scope it cannot apply, and adds nothing for "all"', () => {
    expect(text({ kind: 'any', terms: [{ kind: 'own', userId: U1 }] })).toContain('false');
    expect(text({ kind: 'all' })).not.toContain('project_id');
  });
});
