// AC (P1-04): each scope predicate selects exactly the right rows in real PostgreSQL.
import type { ScopePredicate } from '@nexus/contracts';
import { asc } from 'drizzle-orm';
import { pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDb, type DbHandle } from '../../src/client.js';
import { ScopeColumnError, scopeToSql } from '../../src/scope.js';
import { startTestDatabase, type TestDatabase } from '../support/postgres.js';

const U = {
  me: '00000000-0000-7000-8000-000000000001',
  sub: '00000000-0000-7000-8000-000000000002',
  other: '00000000-0000-7000-8000-000000000003',
};
const B = {
  b1: '00000000-0000-7000-8000-0000000000b1',
  b2: '00000000-0000-7000-8000-0000000000b2',
};
const P = {
  p1: '00000000-0000-7000-8000-0000000000a1',
  p2: '00000000-0000-7000-8000-0000000000a2',
};
const C = { a: '00000000-0000-7000-8000-0000000000c1', b: '00000000-0000-7000-8000-0000000000c2' };
const PARTY = '00000000-0000-7000-8000-0000000000f1';

const sales = pgTable('scope_test_sales', {
  name: text('name').primaryKey(),
  createdBy: uuid('created_by').notNull(),
  branchId: uuid('branch_id'),
  projectId: uuid('project_id'),
  companyId: uuid('company_id').notNull(),
  partyId: uuid('party_id'),
});
const columns = {
  owner: sales.createdBy,
  branch: sales.branchId,
  project: sales.projectId,
  company: sales.companyId,
  party: sales.partyId,
};

let pg: TestDatabase;
let owner: DbHandle;

beforeAll(async () => {
  pg = await startTestDatabase();
  owner = createDb({ connectionString: pg.ownerUrl });
  await owner.pool.query(`create table scope_test_sales (
    name text primary key, created_by uuid not null, branch_id uuid, project_id uuid,
    company_id uuid not null, party_id uuid)`);
  await owner.db.insert(sales).values([
    { name: 'mine', createdBy: U.me, branchId: B.b1, projectId: P.p1, companyId: C.a },
    { name: 'subordinate', createdBy: U.sub, branchId: B.b2, projectId: P.p2, companyId: C.a },
    { name: 'colleague-b1', createdBy: U.other, branchId: B.b1, projectId: P.p2, companyId: C.a },
    { name: 'colleague-p1', createdBy: U.other, branchId: B.b2, projectId: P.p1, companyId: C.a },
    {
      name: 'member',
      createdBy: U.other,
      branchId: null,
      projectId: null,
      companyId: C.a,
      partyId: PARTY,
    },
    { name: 'company-b', createdBy: U.me, branchId: null, projectId: null, companyId: C.b },
  ]);
});

afterAll(async () => {
  await owner?.close();
  await pg?.stop();
});

async function rows(predicate: ScopePredicate) {
  const found = await owner.db
    .select({ name: sales.name })
    .from(sales)
    .where(scopeToSql(predicate, columns))
    .orderBy(asc(sales.name));
  return found.map((r) => r.name);
}

describe('scopeToSql', () => {
  it('all / none', async () => {
    expect(await rows({ kind: 'all' })).toHaveLength(6);
    expect(await rows({ kind: 'none' })).toEqual([]);
    expect(await rows({ kind: 'any', terms: [] })).toEqual([]);
  });

  it('own, team, branch, project, company, self', async () => {
    expect(await rows({ kind: 'any', terms: [{ kind: 'own', userId: U.me }] })).toEqual([
      'company-b',
      'mine',
    ]);
    expect(await rows({ kind: 'any', terms: [{ kind: 'team', userIds: [U.me, U.sub] }] })).toEqual([
      'company-b',
      'mine',
      'subordinate',
    ]);
    expect(await rows({ kind: 'any', terms: [{ kind: 'branch', branchIds: [B.b1] }] })).toEqual([
      'colleague-b1',
      'mine',
    ]);
    expect(await rows({ kind: 'any', terms: [{ kind: 'project', projectIds: [P.p1] }] })).toEqual([
      'colleague-p1',
      'mine',
    ]);
    expect(await rows({ kind: 'any', terms: [{ kind: 'company', companyId: C.b }] })).toEqual([
      'company-b',
    ]);
    expect(await rows({ kind: 'any', terms: [{ kind: 'self', partyId: PARTY }] })).toEqual([
      'member',
    ]);
  });

  it('several terms combine with OR', async () => {
    expect(
      await rows({
        kind: 'any',
        terms: [
          { kind: 'own', userId: U.sub },
          { kind: 'project', projectIds: [P.p1] },
        ],
      }),
    ).toEqual(['colleague-p1', 'mine', 'subordinate']);
  });

  it('a scope whose column the table lacks throws instead of being ignored', () => {
    expect(() =>
      scopeToSql(
        { kind: 'any', terms: [{ kind: 'project', projectIds: [P.p1] }] },
        {
          owner: sales.createdBy,
        },
      ),
    ).toThrow(ScopeColumnError);
    expect(() => scopeToSql({ kind: 'all' }, {})).not.toThrow();
  });

  it('values are bound parameters, never spliced into the SQL', () => {
    const query = owner.db
      .select()
      .from(sales)
      .where(scopeToSql({ kind: 'any', terms: [{ kind: 'own', userId: "x' or '1'='1" }] }, columns))
      .toSQL();
    expect(query.sql).not.toContain("'1'='1");
    expect(query.params).toContain("x' or '1'='1");
  });
});
